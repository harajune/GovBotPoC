// FAQ と取得したページから、出典（data/sources.csv）と区切り（data/chunks.csv）を作る。
import { readCsv, writeCsv } from "./csv.ts";
import { isoDateInJapan } from "./extract.ts";
import { FAQ_UPDATED_ON, LINK, normalizeUrl, type Faq, type FaqLink } from "./faq.ts";
import type { ExtraPage, Page } from "./fetch.ts";

export type Source = {
  id: string;
  kind: "faq" | "page";
  category_id: string;
  title: string;
  url: string;
  ministry: string;
  department: string;
  body: string;
  updated_on: string;
  updated_source: "faq_page" | "body" | "last_modified" | "unknown";
  fetched_on: string;
};
export type Chunk = { id: string; source_id: string; kind: Source["kind"]; category_id: string; text: string };
export type Domain = { domain: string; ministry: string };

// 埋め込みモデルの入力（512トークン）に収まる長さ。
export const CHUNK_MAX_CHARS = 500;
const MIN_PAGE_CHARS = 30;

export function buildSources(faqs: Faq[], links: FaqLink[], extraPages: ExtraPage[], pages: Page[], domains: Domain[]): { sources: Source[]; chunks: Chunk[] } {
  const sources: Source[] = [];
  const chunks: Chunk[] = [];
  const add = (source: Source, texts: string[]) => {
    sources.push(source);
    texts.forEach((text, n) => chunks.push({ id: `${source.id}#${n}`, source_id: source.id, kind: source.kind, category_id: source.category_id, text }));
  };

  for (const faq of faqs) {
    add(
      { id: `faq:${faq.id}`, kind: "faq", category_id: faq.category_id, title: faq.question, url: "", ministry: faq.ministry, department: faq.department, body: faq.answer, updated_on: FAQ_UPDATED_ON, updated_source: "faq_page", fetched_on: "" },
      chunkText(faq.question, faq.answer.replace(LINK, (_, label: string) => label)),
    );
  }

  const categoryOf = new Map(faqs.map((f) => [f.id, f.category_id]));
  const linksByUrl = Map.groupBy(links, (l) => normalizeUrl(l.url));
  const extraByUrl = Map.groupBy(extraPages, (p) => normalizeUrl(p.url));
  for (const page of pages) {
    if (page.status !== "ok") continue;
    const pageLinks = linksByUrl.get(page.url) ?? [];
    const text = plainText(page.text);
    if (text.replace(/^#+\s.*$/gm, "").replace(/\s/g, "").length < MIN_PAGE_CHARS) continue;
    const title = page.title || longest(pageLinks.map((l) => l.label)) || page.final_url;
    add(
      {
        id: page.id,
        kind: "page",
        // ページの分野は、リンクしている FAQ と、FAQ のリンク以外に取り込むページの一覧に書いた分野のうち、最も多いもの。
        category_id: mostCommon([...pageLinks.map((l) => categoryOf.get(l.faq_id)!), ...(extraByUrl.get(page.url) ?? []).map((p) => p.category_id)]),
        title,
        url: page.final_url,
        ministry: ministryOf(new URL(page.final_url).hostname, domains),
        department: "",
        body: "",
        ...updatedOn(page),
        fetched_on: isoDateInJapan(new Date(page.fetched_at)),
      },
      chunkText(title, text),
    );
  }
  return { sources, chunks };
}

// 本文に書かれた更新日を優先し、なければ Last-Modified を使う。
export function updatedOn(page: Pick<Page, "body_updated_on" | "last_modified">): Pick<Source, "updated_on" | "updated_source"> {
  if (page.body_updated_on) return { updated_on: page.body_updated_on, updated_source: "body" };
  if (page.last_modified) return { updated_on: page.last_modified, updated_source: "last_modified" };
  return { updated_on: "", updated_source: "unknown" };
}

export function ministryOf(host: string, domains: Domain[]): string {
  const match = domains.filter((d) => host === d.domain || host.endsWith(`.${d.domain}`)).sort((a, b) => b.domain.length - a.domain.length)[0];
  return match?.ministry ?? "";
}

// Markdown の画像を除き、リンクは表示名だけにする。見出しの記号は、区切りの目印として残す。
export function plainText(markdown: string): string {
  return markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line && !/^[-*|>\s]*$/.test(line))
    .join("\n");
}

// 見出しごとに分け、先頭に題名（FAQ は問い）と見出しを付けて、CHUNK_MAX_CHARS 以内に詰める。
export function chunkText(title: string, text: string, max = CHUNK_MAX_CHARS): string[] {
  const head = `${title.slice(0, 100)}\n`;
  const room = max - head.length;
  const pieces: string[] = [];
  for (const { heading, lines } of sections(text)) {
    const label = heading ? `${heading.slice(0, 60)}\n` : "";
    for (const part of pack(lines.flatMap((l) => split(l, room - label.length)), room - label.length)) pieces.push(label + part);
  }
  return pack(pieces, room).map((p) => head + p);
}

function sections(text: string): { heading: string; lines: string[] }[] {
  const result: { heading: string; lines: string[] }[] = [{ heading: "", lines: [] }];
  for (const line of text.split("\n")) {
    const h = /^#{1,6}\s+(.*)$/.exec(line);
    if (h) result.push({ heading: h[1], lines: [] });
    else result.at(-1)!.lines.push(line);
  }
  return result.filter((s) => s.lines.length > 0);
}

function pack(parts: string[], limit: number): string[] {
  const out: string[] = [];
  for (const part of parts) {
    const last = out.at(-1);
    if (last !== undefined && last.length + 1 + part.length <= limit) out[out.length - 1] = `${last}\n${part}`;
    else out.push(part);
  }
  return out;
}

function split(line: string, limit: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < line.length; i += limit) out.push(line.slice(i, i + limit));
  return out;
}

function longest(values: string[]): string {
  return values.reduce((a, b) => (b.length > a.length ? b : a), "");
}

function mostCommon(values: string[]): string {
  const counts = Map.groupBy(values, (v) => v);
  return [...counts].sort((a, b) => b[1].length - a[1].length)[0][0];
}

if (import.meta.main) {
  const [dataDir = "data"] = process.argv.slice(2);
  const domains = readCsv<Domain>(new URL("./domains.csv", import.meta.url).pathname);
  const { sources, chunks } = buildSources(
    readCsv<Faq>(`${dataDir}/faqs.csv`),
    readCsv<FaqLink>(`${dataDir}/faq_links.csv`),
    readCsv<ExtraPage>(`${dataDir}/extra_pages.csv`),
    readCsv<Page>(`${dataDir}/pages.csv`),
    domains,
  );
  const unmapped = [...new Set(sources.filter((s) => s.kind === "page" && !s.ministry).map((s) => new URL(s.url).hostname))];
  if (unmapped.length) throw new Error(`domains.csv にないホストがあります：${unmapped.join(", ")}`);
  writeCsv<Source>(`${dataDir}/sources.csv`, ["id", "kind", "category_id", "title", "url", "ministry", "department", "body", "updated_on", "updated_source", "fetched_on"], sources);
  writeCsv<Chunk>(`${dataDir}/chunks.csv`, ["id", "source_id", "kind", "category_id", "text"], chunks);
  const pages = sources.filter((s) => s.kind === "page");
  const bySource = Map.groupBy(pages, (s) => s.updated_source);
  console.log(`出典 ${sources.length}件（FAQ ${sources.length - pages.length}、ページ ${pages.length}）、区切り ${chunks.length}件（ページ ${chunks.filter((c) => c.kind === "page").length}）`);
  console.log(`ページの更新日：${[...bySource].map(([k, v]) => `${k} ${v.length}`).join("、")}（取れた割合 ${Math.round((100 * (pages.length - (bySource.get("unknown")?.length ?? 0))) / pages.length)}%）`);
}
