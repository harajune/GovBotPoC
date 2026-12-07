// data/sources.csv と data/chunks.csv を D1 に入れ、区切りを Workers AI で埋め込んで Vectorize に入れる。
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { getPlatformProxy } from "wrangler";
import type { Chunk, Source } from "./build.ts";
import { readCsv } from "./csv.ts";
import type { Category } from "./faq.ts";

const EMBEDDING_MODEL = "@cf/baai/bge-m3";
const BATCH = 50;
const PARALLEL = 4;
// D1 の1つの SQL 文の上限（100KB）より小さくまとめる。
const MAX_STATEMENT_BYTES = 80_000;

type Bindings = {
  AI: { run(model: string, input: { text: string[] }): Promise<unknown> };
  VECTORIZE: { upsert(vectors: { id: string; values: number[]; metadata: Record<string, string> }[]): Promise<unknown> };
};

export function toSql(categories: Category[], sources: Source[], chunks: Chunk[]): string {
  const value = (v: string | null) => (v === null || v === "" ? "NULL" : `'${v.replaceAll("'", "''")}'`);
  const text = (v: string) => `'${v.replaceAll("'", "''")}'`;
  const inserts = (table: string, columns: string[], rows: string[]) => {
    const out: string[] = [];
    let batch: string[] = [];
    let bytes = 0;
    const flush = () => batch.length && out.push(`INSERT INTO ${table} (${columns.join(", ")}) VALUES\n${batch.join(",\n")};`);
    for (const row of rows) {
      const size = Buffer.byteLength(row);
      if (bytes + size > MAX_STATEMENT_BYTES) {
        flush();
        batch = [];
        bytes = 0;
      }
      batch.push(row);
      bytes += size;
    }
    flush();
    return out;
  };
  return [
    "DELETE FROM chunks;",
    "DELETE FROM sources;",
    "DELETE FROM categories;",
    ...inserts("categories", ["id", "name", "ministry", "freshness"], categories.map((c) => `(${[c.id, c.name, c.ministry, c.freshness].map(text).join(", ")})`)),
    ...inserts(
      "sources",
      ["id", "kind", "category_id", "title", "url", "ministry", "department", "body", "updated_on", "updated_source", "fetched_on"],
      sources.map((s) => `(${[s.id, s.kind, s.category_id, s.title, s.url, s.ministry, s.department, s.body].map(text).join(", ")}, ${value(s.updated_on)}, ${text(s.updated_source)}, ${value(s.fetched_on)})`),
    ),
    ...inserts("chunks", ["id", "source_id", "text"], chunks.map((c) => `(${[c.id, c.source_id, c.text].map(text).join(", ")})`)),
  ].join("\n");
}

async function embedAndUpsert(chunks: Chunk[]): Promise<void> {
  const { env, dispose } = await getPlatformProxy<Bindings>();
  try {
    const batches = Array.from({ length: Math.ceil(chunks.length / BATCH) }, (_, i) => chunks.slice(i * BATCH, (i + 1) * BATCH));
    let done = 0;
    const run = async (batch: Chunk[]) => {
      const { data } = (await retry(() => env.AI.run(EMBEDDING_MODEL, { text: batch.map((c) => c.text) }))) as { data: number[][] };
      await retry(() => env.VECTORIZE.upsert(batch.map((c, i) => ({ id: c.id, values: data[i], metadata: { kind: c.kind, category: c.category_id } }))));
      done += batch.length;
      if (done % 1000 < BATCH || done === chunks.length) console.log(`埋め込み ${done}/${chunks.length}`);
    };
    for (let i = 0; i < batches.length; i += PARALLEL) await Promise.all(batches.slice(i, i + PARALLEL).map(run));
  } finally {
    await dispose();
  }
}

async function retry<T>(task: () => Promise<T>, attempts = 4): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await task();
    } catch (error) {
      if (i >= attempts) throw error;
      await new Promise((r) => setTimeout(r, 2 ** i * 1000));
    }
  }
}

if (import.meta.main) {
  const [dataDir = "data"] = process.argv.slice(2);
  const categories = readCsv<Category>(new URL("./categories.csv", import.meta.url).pathname);
  const sources = readCsv<Source>(`${dataDir}/sources.csv`);
  const chunks = readCsv<Chunk>(`${dataDir}/chunks.csv`);
  writeFileSync(`${dataDir}/d1.sql`, toSql(categories, sources, chunks));
  execFileSync("npx", ["wrangler", "d1", "execute", "DB", "--remote", "--yes", "--file", `${dataDir}/d1.sql`], { stdio: "inherit" });
  await embedAndUpsert(chunks);
}
