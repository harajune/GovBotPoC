import { DurableObject } from "cloudflare:workers";
import type { Rejection } from "../shared/admin";
import { todayInJapan } from "./freshness";

// 精算されないまま、この時間がたった予約は数えない。
const RESERVATION_TTL_MS = 10 * 60 * 1000;

type Reservation = { day: string; jpy: number; at: number };

export type DailyUsage = { spentJpy: number; reservedJpy: number; rejected: Record<Rejection, number> };

// 全体で1つの UsageMeter を返す。
export const meterOf = (env: { USAGE: DurableObjectNamespace<UsageMeter> }) => env.USAGE.get(env.USAGE.idFromName("usage"));

// 日本時間の日ごとに、セッションごとの質問数、API利用料（確定分と予約分）、拒否した件数を数える。
// 全体で1つのインスタンスを使い、同時に多くの要求が来ても正確に数える。
export class UsageMeter extends DurableObject {
  // セッションの質問を1つ数える。その日の上限に達していたら、数えずに false を返す。
  async countQuestion(sessionId: string, limit: number): Promise<boolean> {
    const key = `questions:${todayInJapan()}:${sessionId}`;
    const count = (await this.ctx.storage.get<number>(key)) ?? 0;
    if (count >= limit) {
      await this.reject("daily_limit");
      return false;
    }
    await this.ctx.storage.put(key, count + 1);
    return true;
  }

  // 利用料を予約する。その日の確定分と予約分に足して予算を超えるなら、予約せずに null を返す。
  async reserve(jpy: number, budgetJpy: number): Promise<string | null> {
    const day = todayInJapan();
    const { spentJpy, reservedJpy } = await this.usage(day);
    if (spentJpy + reservedJpy + jpy > budgetJpy) return null;
    const id = crypto.randomUUID();
    await this.ctx.storage.put<Reservation>(`reservation:${id}`, { day, jpy, at: Date.now() });
    return id;
  }

  // 予約を消し、実際の利用料を予約した日の確定分に足す。
  async settle(id: string, jpy: number): Promise<void> {
    const reservation = await this.ctx.storage.get<Reservation>(`reservation:${id}`);
    await this.ctx.storage.delete(`reservation:${id}`);
    await this.add(`spent:${reservation?.day ?? todayInJapan()}`, jpy);
  }

  async reject(kind: Rejection): Promise<void> {
    await this.add(`rejected:${todayInJapan()}:${kind}`, 1);
  }

  async usage(day = todayInJapan()): Promise<DailyUsage> {
    const now = Date.now();
    let reservedJpy = 0;
    for (const [key, r] of await this.ctx.storage.list<Reservation>({ prefix: "reservation:" })) {
      if (now - r.at >= RESERVATION_TTL_MS) await this.ctx.storage.delete(key);
      else if (r.day === day) reservedJpy += r.jpy;
    }
    const rejected = await this.ctx.storage.list<number>({ prefix: `rejected:${day}:` });
    return {
      spentJpy: (await this.ctx.storage.get<number>(`spent:${day}`)) ?? 0,
      reservedJpy,
      rejected: {
        turnstile: rejected.get(`rejected:${day}:turnstile`) ?? 0,
        rate_limit: rejected.get(`rejected:${day}:rate_limit`) ?? 0,
        daily_limit: rejected.get(`rejected:${day}:daily_limit`) ?? 0,
      },
    };
  }

  private async add(key: string, n: number): Promise<void> {
    await this.ctx.storage.put(key, ((await this.ctx.storage.get<number>(key)) ?? 0) + n);
  }
}
