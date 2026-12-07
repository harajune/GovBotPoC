// FAQ の xlsx を整形し、data/faqs.csv と data/faq_links.csv に書き出す。
import { readSheet } from "read-excel-file/node";
import { readCsv, writeCsv } from "./csv.ts";

export type Category = { id: string; name: string; ministry: string; freshness: "short" | "normal" };
export type Faq = {
  id: string;
  category_id: string;
  category: string;
  question: string;
  answer: string;
  department: string;
  ministry: string;
  updated_on: string;
};
export type FaqLink = { faq_id: string; label: string; url: string; fetch: "yes" | "no" };

// FAQ の更新日は、総務省の掲載ページに書かれた時点とする。
export const FAQ_UPDATED_ON = "2026-12-02";
export const LINK = /<([^,<>]+),\s*(https?:\/\/[^>\s]+)>/g;

export function isGovUrl(url: string): boolean {
  const host = new URL(url).hostname;
  return host.endsWith(".go.jp") || host.endsWith(".lg.jp");
}

// ページ内の位置（#以降）だけが違う URL は、同じページとして扱う。
export function normalizeUrl(url: string): string {
  const u = new URL(url);
  u.hash = "";
  return u.href;
}

export function extractDepartment(answer: string): string {
  const names = [...answer.matchAll(/担当\s*[：:]\s*([^\n]+)/g)].map((m) => m[1].trim());
  return [...new Set(names)].join("、");
}

export function parseFaqRows(rows: unknown[][], categories: Category[]): { faqs: Faq[]; links: FaqLink[] } {
  const byName = new Map(categories.map((c) => [c.name, c]));
  const faqs: Faq[] = [];
  const links: FaqLink[] = [];
  const seen = new Set<string>();
  for (const row of rows.slice(1)) {
    const [id, categoryName, question, rawAnswer] = row.slice(0, 4).map((c) => (c == null ? "" : String(c).trim()));
    if (!id || !question || !rawAnswer || !categoryName || categoryName === "0") continue;
    const answer = rawAnswer.replace(/\n{2,}/g, "\n");
    const key = `${question}\u0000${answer}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const category = byName.get(categoryName);
    if (!category) throw new Error(`categories.csv にない分野です：${categoryName}`);
    faqs.push({
      id,
      category_id: category.id,
      category: category.name,
      question,
      answer,
      department: extractDepartment(answer),
      ministry: category.ministry,
      updated_on: FAQ_UPDATED_ON,
    });
    for (const m of answer.matchAll(LINK)) {
      links.push({ faq_id: id, label: m[1].trim(), url: m[2], fetch: isGovUrl(m[2]) ? "yes" : "no" });
    }
  }
  return { faqs, links };
}

if (import.meta.main) {
  const [xlsx, outDir = "data"] = process.argv.slice(2);
  if (!xlsx) throw new Error("使い方：node scripts/ingest/faq.ts <FAQのxlsx> [出力先]");
  const categories = readCsv<Category>(new URL("./categories.csv", import.meta.url).pathname);
  const { faqs, links } = parseFaqRows(await readSheet(xlsx, "FAQ一覧"), categories);
  writeCsv<Faq>(`${outDir}/faqs.csv`, ["id", "category_id", "category", "question", "answer", "department", "ministry", "updated_on"], faqs);
  writeCsv<FaqLink>(`${outDir}/faq_links.csv`, ["faq_id", "label", "url", "fetch"], links);
  const targets = new Set(links.filter((l) => l.fetch === "yes").map((l) => normalizeUrl(l.url)));
  console.log(`FAQ ${faqs.length}件、リンク ${links.length}件（取得の対象 ${targets.size}URL）、担当課あり ${faqs.filter((f) => f.department).length}件`);
}
