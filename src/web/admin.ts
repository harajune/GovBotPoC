import type { FeedbackFilter, InteractionPage, Summary } from "../shared/admin";
import type { Outcome } from "../shared/interactions";
import { refusalOf } from "./ask";

export type Period = { from: string; to: string };
export type LogFilter = { outcome: Outcome | ""; category: string; feedback: FeedbackFilter | ""; q: string };

// 管理用の API から読む。空の条件は送らない。
async function get<T>(path: string, params: Record<string, string>): Promise<T> {
  const query = new URLSearchParams(Object.entries(params).filter(([, value]) => value));
  const res = await fetch(`/api/admin${path}?${query}`);
  if (!res.ok) throw await refusalOf(res);
  return (await res.json()) as T;
}

export const fetchSummary = (period: Period) => get<Summary>("/summary", period);

export const fetchInteractions = (period: Period, filter: LogFilter, before = "") => get<InteractionPage>("/interactions", { ...period, ...filter, before });
