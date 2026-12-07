import { Hono } from "hono";
import type { DailyStats, FeedbackFilter, InteractionItem, InteractionPage, Rejection, Summary } from "../shared/admin";
import type { ApiError } from "../shared/ask";
import { OUTCOMES, type Outcome } from "../shared/interactions";
import { verifyAccess, type AccessBindings } from "./access";
import { todayInJapan } from "./freshness";
import { meterOf, type UsageMeter } from "./usage";

type AdminBindings = AccessBindings & { DB: D1Database; USAGE: DurableObjectNamespace<UsageMeter>; DAILY_BUDGET_JPY: number };

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_DAYS = 31;
const DEFAULT_DAYS = 7;
const PAGE_SIZE = 50;
const MAX_KEYWORD_CHARS = 100;
const FEEDBACK_FILTERS: Record<FeedbackFilter, string> = { resolved: "f.resolved = 1", unresolved: "f.resolved = 0", none: "f.resolved IS NULL" };

type Row = {
  id: string;
  created_at: number;
  category: string | null;
  question: string;
  answer: string;
  outcome: Outcome;
  cited: string;
  stale: number;
  input_tokens: number;
  output_tokens: number;
  cost_jpy: number;
  first_text_ms: number | null;
  total_ms: number;
  resolved: number | null;
};

type Period = { from: string; to: string; days: string[]; start: number; end: number };

const failure = (error: ApiError) => ({ error });
const startOf = (day: string) => Date.parse(`${day}T00:00:00+09:00`);
const isDay = (day: string) => /^\d{4}-\d{2}-\d{2}$/.test(day) && todayInJapan(new Date(startOf(day))) === day;
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
const ratio = (part: number, whole: number) => (whole ? part / whole : null);
const percentile = (sorted: number[], q: number) => (sorted.length ? sorted[Math.ceil(q * sorted.length) - 1] : null);

// 日本時間の日付の期間を読む。省いたときは、今日までの7日間とする。
function periodOf(from: string | undefined, to: string | undefined): Period | null {
  const last = to ?? todayInJapan();
  if (!isDay(last)) return null;
  const first = from ?? todayInJapan(new Date(startOf(last) - (DEFAULT_DAYS - 1) * DAY_MS));
  if (!isDay(first)) return null;
  const count = (startOf(last) - startOf(first)) / DAY_MS + 1;
  if (count < 1 || count > MAX_DAYS) return null;
  const days = Array.from({ length: count }, (_, i) => todayInJapan(new Date(startOf(first) + i * DAY_MS)));
  return { from: first, to: last, days, start: startOf(first), end: startOf(last) + DAY_MS };
}

// 1日分の KPI を計算する。回答した件数は、生成AIが回答か聞き返しを返した件数とする。
function dailyStats(day: string, rows: Row[], rejected: Record<Rejection, number>): DailyStats {
  const answered = rows.filter((r) => r.outcome === "answered" || r.outcome === "clarified");
  const withFeedback = rows.filter((r) => r.resolved !== null);
  const latencies = rows.flatMap((r) => (r.first_text_ms === null ? [] : [r.first_text_ms])).toSorted((a, b) => a - b);
  const costJpy = sum(rows.map((r) => r.cost_jpy));
  return {
    day,
    interactions: rows.length,
    feedback: withFeedback.length,
    resolutionRate: ratio(withFeedback.filter((r) => r.resolved === 1).length, withFeedback.length),
    noAnswerRate: ratio(rows.filter((r) => r.outcome === "no_answer").length, rows.length),
    costJpy,
    costPerAnswerJpy: ratio(costJpy, answered.length),
    inputTokens: sum(rows.map((r) => r.input_tokens)),
    outputTokens: sum(rows.map((r) => r.output_tokens)),
    firstTextMs: { p50: percentile(latencies, 0.5), p90: percentile(latencies, 0.9) },
    staleRate: ratio(answered.filter((r) => r.stale).length, answered.length),
    rejected,
  };
}

function itemOf(r: Row): InteractionItem {
  return {
    id: r.id,
    createdAt: r.created_at,
    category: r.category,
    question: r.question,
    answer: r.answer,
    outcome: r.outcome,
    cited: JSON.parse(r.cited) as string[],
    stale: r.stale === 1,
    inputTokens: r.input_tokens,
    outputTokens: r.output_tokens,
    costJpy: r.cost_jpy,
    firstTextMs: r.first_text_ms,
    totalMs: r.total_ms,
    resolved: r.resolved === null ? null : r.resolved === 1,
  };
}

const SELECT = `SELECT i.*, f.resolved FROM interactions i LEFT JOIN feedback f ON f.interaction_id = i.id`;

export const admin = new Hono<{ Bindings: AdminBindings }>();

admin.use("*", async (c, next) => {
  if (!(await verifyAccess(c.env, c.req.header("cf-access-jwt-assertion")))) return c.json(failure("forbidden"), 403);
  await next();
});

// 期間の日ごとの KPI と拒否した件数、分野ごとの質問件数、今日の利用料を返す。
admin.get("/summary", async (c) => {
  const period = periodOf(c.req.query("from"), c.req.query("to"));
  if (!period) return c.json(failure("invalid"), 400);

  const meter = meterOf(c.env);
  const today = todayInJapan();
  const [{ results: rows }, { results: categories }, usages, todayUsage] = await Promise.all([
    c.env.DB.prepare(`${SELECT} WHERE i.created_at >= ? AND i.created_at < ?`).bind(period.start, period.end).all<Row>(),
    c.env.DB.prepare("SELECT category, COUNT(*) AS count FROM interactions WHERE created_at >= ? AND created_at < ? GROUP BY category ORDER BY count DESC, category")
      .bind(period.start, period.end)
      .all<{ category: string | null; count: number }>(),
    Promise.all(period.days.map((day) => meter.usage(day))),
    meter.usage(today),
  ]);

  return c.json({
    from: period.from,
    to: period.to,
    days: period.days.map((day, i) => dailyStats(day, rows.filter((r) => todayInJapan(new Date(r.created_at)) === day), usages[i].rejected)),
    categories,
    today: { day: today, spentJpy: todayUsage.spentJpy, reservedJpy: todayUsage.reservedJpy, budgetJpy: c.env.DAILY_BUDGET_JPY },
  } satisfies Summary);
});

// 質問と回答の記録を、新しい順に50件ずつ返す。期間、結果、分野、フィードバック、キーワードで絞り込める。
admin.get("/interactions", async (c) => {
  const { from, to, outcome, category, feedback, q, before } = c.req.query();
  const period = periodOf(from, to);
  const cursor = before ? /^(\d+)\.([\w-]+)$/.exec(before) : null;
  const invalid =
    !period ||
    (outcome && !OUTCOMES.includes(outcome as Outcome)) ||
    (feedback && !(feedback in FEEDBACK_FILTERS)) ||
    (q && q.length > MAX_KEYWORD_CHARS) ||
    (before && !cursor);
  if (invalid) return c.json(failure("invalid"), 400);

  const where = ["i.created_at >= ?", "i.created_at < ?"];
  const params: (string | number)[] = [period.start, period.end];
  if (outcome) {
    where.push("i.outcome = ?");
    params.push(outcome);
  }
  if (category) {
    where.push("i.category = ?");
    params.push(category);
  }
  if (feedback) where.push(FEEDBACK_FILTERS[feedback as FeedbackFilter]);
  if (q) {
    const pattern = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
    where.push("(i.question LIKE ? ESCAPE '\\' OR i.answer LIKE ? ESCAPE '\\')");
    params.push(pattern, pattern);
  }
  if (cursor) {
    where.push("(i.created_at < ? OR (i.created_at = ? AND i.id < ?))");
    params.push(Number(cursor[1]), Number(cursor[1]), cursor[2]);
  }

  const { results } = await c.env.DB.prepare(`${SELECT} WHERE ${where.join(" AND ")} ORDER BY i.created_at DESC, i.id DESC LIMIT ?`)
    .bind(...params, PAGE_SIZE + 1)
    .all<Row>();
  const items = results.slice(0, PAGE_SIZE).map(itemOf);
  const last = items.at(-1);
  return c.json({ items, next: results.length > PAGE_SIZE && last ? `${last.createdAt}.${last.id}` : null } satisfies InteractionPage);
});
