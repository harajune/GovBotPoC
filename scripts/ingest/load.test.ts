import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import type { Chunk, Source } from "./build.ts";
import { toSql } from "./load.ts";

const source = (overrides: Partial<Source>): Source => ({
  id: "faq:A-1",
  kind: "faq",
  category_id: "c07",
  title: "妊娠したら？",
  url: "",
  ministry: "こども家庭庁",
  department: "",
  body: "届出をします。",
  updated_on: "2026-12-02",
  updated_source: "faq_page",
  fetched_on: "",
  ...overrides,
});

function load(sql: string) {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(readFileSync(new URL("../../migrations/0001_sources.sql", import.meta.url), "utf-8"));
  db.exec(sql);
  return db;
}

describe("toSql", () => {
  const categories = [{ id: "c07", name: "子育て", ministry: "こども家庭庁", freshness: "normal" as const }];

  it("D1 のスキーマにそのまま入り、引用符を含む文字と、空の日付（NULL）を保つ", () => {
    const sources = [source({ body: "「'」を含む回答。\n2行目" }), source({ id: "page:1", kind: "page", title: "It's a page", url: "https://www.cfa.go.jp/a", updated_on: "", updated_source: "unknown", fetched_on: "2026-12-07" })];
    const chunks: Chunk[] = [{ id: "faq:A-1#0", source_id: "faq:A-1", kind: "faq", category_id: "c07", text: "O'Brien" }];

    const db = load(toSql(categories, sources, chunks));

    expect(db.prepare("SELECT id, body, title, updated_on, fetched_on FROM sources ORDER BY id").all()).toEqual([
      { id: "faq:A-1", body: "「'」を含む回答。\n2行目", title: "妊娠したら？", updated_on: "2026-12-02", fetched_on: null },
      { id: "page:1", body: "届出をします。", title: "It's a page", updated_on: null, fetched_on: "2026-12-07" },
    ]);
    expect(db.prepare("SELECT text FROM chunks").all()).toEqual([{ text: "O'Brien" }]);
  });

  it("入れ直すと、前に入れた出典は残らない", () => {
    const db = load(toSql(categories, [source({ id: "faq:OLD" })], []));
    db.exec(toSql(categories, [source({})], []));
    expect(db.prepare("SELECT id FROM sources").all()).toEqual([{ id: "faq:A-1" }]);
  });

  it("1つの SQL 文を D1 の上限（100KB）より小さく保つ", () => {
    const sources = Array.from({ length: 300 }, (_, i) => source({ id: `faq:A-${i}`, body: "あ".repeat(1000) }));
    const statements = toSql(categories, sources, []).split(/;\n/);
    expect(statements.length).toBeGreaterThan(3);
    for (const s of statements) expect(Buffer.byteLength(s)).toBeLessThan(100_000);
  });
});
