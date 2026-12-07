import type { Outcome } from "./interactions";

export type Rejection = "turnstile" | "rate_limit" | "daily_limit";

// 日本時間の1日分の KPI と利用量。割合と1回答あたりのコストは、分母が0のとき null にする。
export type DailyStats = {
  day: string;
  interactions: number;
  feedback: number;
  resolutionRate: number | null;
  noAnswerRate: number | null;
  costJpy: number;
  costPerAnswerJpy: number | null;
  inputTokens: number;
  outputTokens: number;
  firstTextMs: { p50: number | null; p90: number | null };
  staleRate: number | null;
  rejected: Record<Rejection, number>;
};

export type Summary = {
  from: string;
  to: string;
  days: DailyStats[];
  categories: { category: string | null; count: number }[];
  today: { day: string; spentJpy: number; reservedJpy: number; budgetJpy: number };
};

export type FeedbackFilter = "resolved" | "unresolved" | "none";

export type InteractionItem = {
  id: string;
  createdAt: number;
  category: string | null;
  question: string;
  answer: string;
  outcome: Outcome;
  cited: string[];
  stale: boolean;
  inputTokens: number;
  outputTokens: number;
  costJpy: number;
  firstTextMs: number | null;
  totalMs: number;
  resolved: boolean | null;
};

export type InteractionPage = { items: InteractionItem[]; next: string | null };
