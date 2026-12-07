import { describe, expect, it } from "vitest";
import { fetchPages, fetchTargets } from "./fetch.ts";

// 要求を記録し、routes で決めた応答を返す fetch。決めていない robots.txt は 404 にする。
function fakeFetch(routes: Record<string, () => Response>) {
  const requests: { url: string; at: number }[] = [];
  const fetch = async (input: RequestInfo | URL) => {
    const url = String(input);
    requests.push({ url, at: Date.now() });
    await new Promise((r) => setTimeout(r, 5));
    const route = routes[url] ?? (url.endsWith("/robots.txt") ? () => new Response("", { status: 404 }) : undefined);
    return route?.() ?? new Response("not found", { status: 404 });
  };
  return { fetch: fetch as typeof globalThis.fetch, requests };
}

const html = (body: string, headers: Record<string, string> = {}) => () =>
  new Response(`<html><head><title>題名</title></head><body><main><h1>題名</h1><p>${body}</p></main></body></html>`, { headers: { "content-type": "text/html; charset=utf-8", ...headers } });
const BODY = "妊娠したら、市区町村に妊娠の届出をしてください。".repeat(5);

describe("fetchPages", () => {
  it("HTML の本文を取り出し、取得の結果を記録する", async () => {
    const { fetch } = fakeFetch({ "https://www.cfa.go.jp/a.html": html(BODY) });

    const [page] = await fetchPages(["https://www.cfa.go.jp/a.html"], { fetch, minIntervalMs: 0 });

    expect(page).toMatchObject({ url: "https://www.cfa.go.jp/a.html", status: "ok", content_type: "html", title: "題名" });
    expect(page.text).toContain("妊娠の届出");
  });

  it("robots.txt で禁止されたページは取得しない", async () => {
    const { fetch, requests } = fakeFetch({
      "https://www.npa.go.jp/robots.txt": () => new Response("User-agent: *\nDisallow: /private/"),
      "https://www.npa.go.jp/private/a.html": html(BODY),
    });

    const [page] = await fetchPages(["https://www.npa.go.jp/private/a.html"], { fetch, minIntervalMs: 0 });

    expect(page.status).toBe("robots");
    expect(requests.map((r) => r.url)).not.toContain("https://www.npa.go.jp/private/a.html");
  });

  it("robots.txt を取得できない（5xx）ホストのページは取得しない", async () => {
    const { fetch, requests } = fakeFetch({ "https://www.npa.go.jp/robots.txt": () => new Response("", { status: 503 }), "https://www.npa.go.jp/a.html": html(BODY) });

    const [page] = await fetchPages(["https://www.npa.go.jp/a.html"], { fetch, minIntervalMs: 0 });

    expect(page.status).toBe("robots");
    expect(requests).toHaveLength(1);
  });

  it("同じホストへは、前の要求が終わってから間隔をあけて要求する", async () => {
    const urls = ["https://www.mhlw.go.jp/a.html", "https://www.mhlw.go.jp/b.html", "https://www.mhlw.go.jp/c.html"];
    const { fetch, requests } = fakeFetch(Object.fromEntries(urls.map((u) => [u, html(BODY)])));

    await fetchPages(urls, { fetch, minIntervalMs: 100 });

    const times = requests.map((r) => r.at);
    expect(times).toHaveLength(4);
    for (let i = 1; i < times.length; i++) expect(times[i] - times[i - 1]).toBeGreaterThanOrEqual(100);
  });

  it("go.jp と lg.jp 以外へ転送されるページは取得しない", async () => {
    const { fetch, requests } = fakeFetch({
      "https://www.soumu.go.jp/a.html": () => new Response(null, { status: 302, headers: { location: "https://www.example.com/a.html" } }),
    });

    const [page] = await fetchPages(["https://www.soumu.go.jp/a.html"], { fetch, minIntervalMs: 0 });

    expect(page).toMatchObject({ status: "not_gov", final_url: "https://www.example.com/a.html" });
    expect(requests.map((r) => r.url)).not.toContain("https://www.example.com/a.html");
  });

  it("go.jp の中での転送はたどり、転送先の URL を記録する", async () => {
    const { fetch } = fakeFetch({
      "https://sukoyaka21.cfa.go.jp/a": () => new Response(null, { status: 301, headers: { location: "/b" } }),
      "https://sukoyaka21.cfa.go.jp/b": html(BODY),
    });

    const [page] = await fetchPages(["https://sukoyaka21.cfa.go.jp/a"], { fetch, minIntervalMs: 0 });

    expect(page).toMatchObject({ status: "ok", url: "https://sukoyaka21.cfa.go.jp/a", final_url: "https://sukoyaka21.cfa.go.jp/b" });
  });

  it("エラーの状態と、本文のないページを記録する", async () => {
    const { fetch } = fakeFetch({ "https://www.mofa.go.jp/a.html": () => new Response("forbidden", { status: 403 }), "https://www.mofa.go.jp/b.html": html("") });

    const pages = await fetchPages(["https://www.mofa.go.jp/a.html", "https://www.mofa.go.jp/b.html"], { fetch, minIntervalMs: 0 });

    expect(pages.map((p) => p.status)).toEqual(["http_403", "empty"]);
  });

  it("Last-Modified は、要求のたびに作られたもの（Date とほぼ同じ）でなければ記録する", async () => {
    const { fetch } = fakeFetch({
      "https://www.nta.go.jp/a.html": html(BODY, { "last-modified": "Tue, 01 Apr 2025 03:00:00 GMT", date: "Mon, 07 Dec 2026 01:00:00 GMT" }),
      "https://www.nta.go.jp/b.html": html(BODY, { "last-modified": "Mon, 07 Dec 2026 01:00:00 GMT", date: "Mon, 07 Dec 2026 01:00:00 GMT" }),
    });

    const pages = await fetchPages(["https://www.nta.go.jp/a.html", "https://www.nta.go.jp/b.html"], { fetch, minIntervalMs: 0 });

    expect(pages.map((p) => p.last_modified)).toEqual(["2025-04-01", ""]);
  });
});

describe("fetchTargets", () => {
  it("FAQ のリンクのうち取得の対象のものと、FAQ のリンク以外に取り込むページを、ページ内の位置を除いて重複なく取得の対象にする", () => {
    const links = [
      { faq_id: "A-1", label: "こちら", url: "https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/1199.htm#a", fetch: "yes" as const },
      { faq_id: "A-2", label: "関係団体", url: "https://www.example.com/a.html", fetch: "no" as const },
    ];
    const extraPages = [
      { url: "https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/1199.htm", category_id: "c09" },
      { url: "https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/1120.htm", category_id: "c09" },
    ];

    expect(fetchTargets(links, extraPages)).toEqual([
      "https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/1199.htm",
      "https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/1120.htm",
    ]);
  });
});
