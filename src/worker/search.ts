import type { RelatedFaq } from "../shared/ask";

export const EMBEDDING_MODEL = "@cf/baai/bge-m3";
// 最も近い FAQ の類似度がこれに届かなければ、生成AIを呼ばずに回答不能とする。
const MIN_FAQ_SCORE = 0.5;
// ページの区切りは、類似度がこれに届くものだけを生成AIに渡す。
const MIN_PAGE_SCORE = 0.63;
const TOP_K = 20;
const MAX_FAQS = 5;
const MAX_PAGE_CHUNKS = 5;
const MAX_RELATED_FAQS = 10;
// 会話の質問を、今の質問に足すときの重み。
const HISTORY_WEIGHT = 0.6;

export type SearchBindings = { AI: Ai; VECTORIZE: VectorizeIndex; DB: D1Database };

export type Source = {
  id: string;
  kind: "faq" | "page";
  category: string;
  freshness: "short" | "normal";
  title: string;
  url: string;
  ministry: string;
  department: string;
  body: string;
  updated_on: string | null;
  fetched_on: string | null;
};

export type PageChunk = { id: string; text: string; source: Source };

export type SearchResult = {
  category: string | null;
  faqs: Source[];
  pageChunks: PageChunk[];
  relatedFaqs: RelatedFaq[];
};

// previousQuestions は、会話のそれまでの質問。
export async function search(env: SearchBindings, question: string, previousQuestions: string[] = []): Promise<SearchResult | null> {
  const texts = previousQuestions.length ? [question, previousQuestions.join("\n")] : [question];
  const { data } = (await env.AI.run(EMBEDDING_MODEL, { text: texts })) as { data: number[][] };
  // 「それはいつまで？」のような続きの質問は会話の話題で探し、話題を変えた質問は今の質問の話題で探せるよう、
  // 会話の質問のベクトルを今の質問より軽く足す。
  const [current, history] = data;
  const vector = history ? current.map((x, i) => x + HISTORY_WEIGHT * history[i]) : current;
  // FAQ とページは別々に探し、ページの区切りが FAQ を押し出さないようにする。
  // 候補選びは近似で、少ない件数で探すと上位の区切りが漏れるため、ページも FAQ と同じ件数を探す。
  // しきい値と順位は、近似ではなく正確な類似度で決める。
  const [faqMatches, pageMatches] = await Promise.all(
    (["faq", "page"] as const).map(async (kind) => (await env.VECTORIZE.query(vector, { topK: TOP_K, returnValues: true, filter: { kind } })).matches),
  );
  if (!faqMatches.length || faqMatches[0].score < MIN_FAQ_SCORE) return null;

  const matches = [...faqMatches, ...pageMatches.filter((m) => m.score >= MIN_PAGE_SCORE).slice(0, MAX_PAGE_CHUNKS)];
  const ids = matches.map((m) => m.id);
  const { results } = await env.DB.prepare(
    `SELECT c.id AS chunk_id, c.text, s.id, s.kind, cat.name AS category, cat.freshness, s.title, s.url, s.ministry, s.department, s.body, s.updated_on, s.fetched_on
     FROM chunks c JOIN sources s ON s.id = c.source_id JOIN categories cat ON cat.id = s.category_id
     WHERE c.id IN (${ids.map(() => "?").join(", ")})`,
  )
    .bind(...ids)
    .all<Source & { chunk_id: string; text: string }>();
  const rows = new Map(results.map((r) => [r.chunk_id, r]));
  const hits = matches.flatMap((m) => {
    const row = rows.get(m.id);
    if (!row) return [];
    const { chunk_id, text, ...source } = row;
    return [{ score: m.score, chunkId: chunk_id, text, source }];
  });

  const faqHits = uniqueBy(
    hits.filter((h) => h.source.kind === "faq"),
    (h) => h.source.id,
  );
  return {
    category: vote(faqHits.map((h) => [h.source.category, h.score])),
    faqs: faqHits.slice(0, MAX_FAQS).map((h) => h.source),
    pageChunks: hits
      .filter((h) => h.source.kind === "page")
      .map((h) => ({ id: h.chunkId, text: h.text, source: h.source })),
    relatedFaqs: faqHits.slice(0, MAX_RELATED_FAQS).map(({ source: s }) => ({
      id: s.id.replace(/^faq:/, ""),
      category: s.category,
      question: s.title,
      answer: s.body,
      department: s.department,
    })),
  };
}

// 分野は、FAQ の分野を類似度で重みづけした多数決で決める。
function vote(entries: [string, number][]): string | null {
  const totals = new Map<string, number>();
  for (const [category, score] of entries) totals.set(category, (totals.get(category) ?? 0) + score);
  return [...totals].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

function uniqueBy<T>(items: T[], key: (item: T) => string): T[] {
  const seen = new Set<string>();
  return items.filter((item) => !seen.has(key(item)) && seen.add(key(item)));
}
