import { describe, expect, it } from "vitest";
import { buildSources, chunkText, ministryOf, plainText, updatedOn } from "./build.ts";
import type { Faq, FaqLink } from "./faq.ts";
import type { Page } from "./fetch.ts";

const faq = (id: string, category_id: string, answer = "届出をします。"): Faq => ({
  id,
  category_id,
  category: "",
  question: `問い${id}`,
  answer,
  department: "",
  ministry: "こども家庭庁",
  updated_on: "2026-12-02",
});
const page = (url: string, overrides: Partial<Page> = {}): Page => ({
  id: `page:${url.length}`,
  url,
  final_url: url,
  status: "ok",
  content_type: "html",
  title: "妊娠したら",
  site: "",
  last_modified: "",
  body_updated_on: "",
  fetched_at: "2026-12-07T01:00:00Z",
  text: "## 届出\n妊娠したら、お住まいの市区町村に妊娠の届出をしてください。母子健康手帳が交付されます。",
  ...overrides,
});
const domains = [
  { domain: "mhlw.go.jp", ministry: "厚生労働省" },
  { domain: "cfa.go.jp", ministry: "こども家庭庁" },
  { domain: "kaigokensaku.mhlw.go.jp", ministry: "介護サービス情報公表システム" },
  { domain: "nta.go.jp", ministry: "国税庁" },
];

describe("chunkText", () => {
  const lines = Array.from({ length: 40 }, (_, i) => `${i + 1}行目の説明です。`.padEnd(30, "あ"));
  const text = `前書きです。\n## 申請の方法\n${lines.slice(0, 20).join("\n")}\n## 必要なもの\n${lines.slice(20).join("\n")}`;

  it("どの区切りも500文字以内で、先頭に題名を付ける", () => {
    const chunks = chunkText("出産育児一時金", text);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) {
      expect(c.length).toBeLessThanOrEqual(500);
      expect(c.startsWith("出産育児一時金\n")).toBe(true);
    }
  });

  it("本文はどこかの区切りにすべて入り、見出しの続きの区切りにも見出しを付ける", () => {
    const chunks = chunkText("出産育児一時金", text);
    for (const line of lines) expect(chunks.some((c) => c.includes(line))).toBe(true);
    const withLastLine = chunks.find((c) => c.includes(lines[39]))!;
    expect(withLastLine).toContain("必要なもの");
  });

  it("短い見出しの節は、500文字を超えない範囲でまとめる", () => {
    const sections = Array.from({ length: 12 }, (_, i) => `## 見出し${i + 1}\n${"あ".repeat(100 + i * 20)}`).join("\n");
    const chunks = chunkText("題名", sections);
    expect(chunks.length).toBeLessThan(12);
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(500);
  });

  it("500文字を超える1行も分けて入れる", () => {
    const chunks = chunkText("題名", "あ".repeat(1200));
    expect(chunks.every((c) => c.length <= 500)).toBe(true);
    expect(chunks.map((c) => c.replace("題名\n", "")).join("")).toBe("あ".repeat(1200));
  });
});

describe("plainText", () => {
  it("画像を除き、リンクは表示名だけにする", () => {
    expect(plainText("## 見出し\n[![ロゴ](/logo.png)](/)\n詳しくは[こちらのページ](https://www.cfa.go.jp/a)をご覧ください。")).toBe("## 見出し\n詳しくはこちらのページをご覧ください。");
  });
});

describe("updatedOn", () => {
  it("本文に書かれた更新日を優先し、なければ Last-Modified、どちらもなければ不明にする", () => {
    expect(updatedOn({ body_updated_on: "2025-04-01", last_modified: "2026-10-14" })).toEqual({ updated_on: "2025-04-01", updated_source: "body" });
    expect(updatedOn({ body_updated_on: "", last_modified: "2026-10-14" })).toEqual({ updated_on: "2026-10-14", updated_source: "last_modified" });
    expect(updatedOn({ body_updated_on: "", last_modified: "" })).toEqual({ updated_on: "", updated_source: "unknown" });
  });
});

describe("ministryOf", () => {
  it("ホストに最も長く一致するドメインの所管を返す", () => {
    expect(ministryOf("www.mhlw.go.jp", domains)).toBe("厚生労働省");
    expect(ministryOf("www.kaigokensaku.mhlw.go.jp", domains)).toBe("介護サービス情報公表システム");
    expect(ministryOf("mhlw.go.jp", domains)).toBe("厚生労働省");
    expect(ministryOf("notmhlw.go.jp", domains)).toBe("");
  });
});

describe("buildSources", () => {
  const url = "https://www.mhlw.go.jp/a.html";
  const links: FaqLink[] = [
    { faq_id: "A-1", label: "こちら", url, fetch: "yes" },
    { faq_id: "C-1", label: "医療保険のページ", url: `${url}#top`, fetch: "yes" },
    { faq_id: "C-2", label: "こちら", url, fetch: "yes" },
  ];

  it("FAQ は1問を1つの出典にし、区切りの本文ではリンクを表示名だけにする", () => {
    const { sources, chunks } = buildSources([faq("A-1", "c07", "詳しくは<こちらのページ,https://www.cfa.go.jp/a>をご覧ください。")], [], [], [], domains);
    expect(sources[0]).toMatchObject({ id: "faq:A-1", kind: "faq", category_id: "c07", body: "詳しくは<こちらのページ,https://www.cfa.go.jp/a>をご覧ください。", updated_on: "2026-12-02" });
    expect(chunks).toEqual([{ id: "faq:A-1#0", source_id: "faq:A-1", kind: "faq", category_id: "c07", text: "問いA-1\n詳しくはこちらのページをご覧ください。" }]);
  });

  it("ページの分野はリンクしている FAQ に最も多い分野にし、所管はドメインで決める", () => {
    const { sources } = buildSources([faq("A-1", "c07"), faq("C-1", "c08"), faq("C-2", "c08")], links, [], [page(url)], domains);
    expect(sources.find((s) => s.kind === "page")).toMatchObject({ category_id: "c08", ministry: "厚生労働省", url, fetched_on: "2026-12-07" });
  });

  it("題名のない PDF は、リンクの表示名のうち最も長いものを題名にする", () => {
    const { sources } = buildSources([faq("A-1", "c07"), faq("C-1", "c08"), faq("C-2", "c08")], links, [], [page(url, { title: "", content_type: "pdf" })], domains);
    expect(sources.find((s) => s.kind === "page")?.title).toBe("医療保険のページ");
  });

  it("取得できなかったページと、本文がほとんどないページは入れない", () => {
    const { sources } = buildSources([faq("A-1", "c07")], links, [], [page(url, { status: "http_403" }), page(`${url}?b`, { text: "## 見出し\n短い" })], domains);
    expect(sources.filter((s) => s.kind === "page")).toEqual([]);
  });

  it("FAQ からリンクされていないページも、FAQ のリンク以外に取り込むページの一覧にあれば、一覧に書いた分野の出典にする", () => {
    const taxAnswer = "https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/1199.htm";
    const { sources, chunks } = buildSources([faq("A-1", "c07")], [], [{ url: taxAnswer, category_id: "c09" }], [page(taxAnswer, { title: "No.1199 基礎控除｜国税庁" })], domains);
    expect(sources.find((s) => s.kind === "page")).toMatchObject({ category_id: "c09", ministry: "国税庁", title: "No.1199 基礎控除｜国税庁", url: taxAnswer });
    expect(chunks.filter((c) => c.kind === "page").map((c) => c.category_id)).toEqual(["c09"]);
  });
});
