// ユニットテスト用の出典。子育ての FAQ 12件、防災の FAQ 2件、子育てのページ 6件。
type SourceRow = {
  id: string;
  kind: "faq" | "page";
  category_id: string;
  title: string;
  url: string;
  ministry: string;
  department: string;
  body: string;
  updated_on: string | null;
  updated_source: string;
  fetched_on: string | null;
};

function daysAgo(days: number): string {
  return new Date(Date.now() + 9 * 3600_000 - days * 86400_000).toISOString().slice(0, 10);
}

const faqs: SourceRow[] = Array.from({ length: 12 }, (_, i) => ({
  id: `faq:A-${i + 1}`,
  kind: "faq",
  category_id: "c07",
  title: `子育ての問い${i + 1}`,
  url: "",
  ministry: "こども家庭庁",
  department: i === 0 ? "母子保健課" : "",
  body: `子育ての回答${i + 1}です。\n<詳しくはこちら,https://www.cfa.go.jp/a${i + 1}>`,
  updated_on: "2026-12-02",
  updated_source: "faq_page",
  fetched_on: null,
}));

const disasterFaqs: SourceRow[] = [1, 2].map((n) => ({ ...faqs[0], id: `faq:M-${n}`, category_id: "c13", title: `防災の問い${n}`, ministry: "内閣府（防災担当）", department: "", body: "防災の回答です。" }));

// p1 は新しい、p2 は2年前、p3 は更新日が不明、p4 は5年前。
const pageDates = [daysAgo(10), daysAgo(730), null, daysAgo(1825), daysAgo(10), daysAgo(10)];
const pages: SourceRow[] = pageDates.map((updated_on, i) => ({
  id: `page:p${i + 1}`,
  kind: "page",
  category_id: "c07",
  title: `子育てのページ${i + 1}`,
  url: `https://www.cfa.go.jp/p${i + 1}`,
  ministry: "こども家庭庁",
  department: "",
  body: "",
  updated_on,
  updated_source: updated_on ? "body" : "unknown",
  fetched_on: daysAgo(0),
}));

export const SOURCES = [...faqs, ...disasterFaqs, ...pages];

export async function seed(db: D1Database): Promise<void> {
  await db.batch([
    db.prepare("DELETE FROM chunks"),
    db.prepare("DELETE FROM sources"),
    db.prepare("DELETE FROM categories"),
    db.prepare("INSERT INTO categories VALUES ('c07', '子育て', 'こども家庭庁', 'normal'), ('c13', '防災・災害対応', '内閣府（防災担当）', 'short')"),
    ...SOURCES.flatMap((s) => [
      db.prepare("INSERT INTO sources VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(s.id, s.kind, s.category_id, s.title, s.url, s.ministry, s.department, s.body, s.updated_on, s.updated_source, s.fetched_on),
      db.prepare("INSERT INTO chunks VALUES (?, ?, ?)").bind(`${s.id}#0`, s.id, `${s.title}\n${s.kind === "page" ? "ページの本文です。" : s.body}`),
    ]),
  ]);
}
