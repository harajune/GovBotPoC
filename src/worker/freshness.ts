import type { Freshness } from "../shared/ask";

// 分野の鮮度の区分ごとの期間（月）。short は災害と時事の分野。
const PERIODS = { short: { fresh: 3, check: 12 }, normal: { fresh: 12, check: 36 } } as const;

export function freshness(updatedOn: string | null, period: keyof typeof PERIODS, today: string): Freshness {
  if (!updatedOn) return "check";
  if (updatedOn >= monthsBefore(today, PERIODS[period].fresh)) return "fresh";
  if (updatedOn >= monthsBefore(today, PERIODS[period].check)) return "check";
  return "stale";
}

export function todayInJapan(now = new Date()): string {
  return new Date(now.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function monthsBefore(isoDate: string, months: number): string {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() - months);
  return date.toISOString().slice(0, 10);
}
