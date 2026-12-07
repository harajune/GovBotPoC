import type { BetaUsage } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import type { AskEvent } from "../shared/ask";
import type { Outcome } from "../shared/interactions";
import { mask } from "./mask";

// 画面に送ったイベントから、1回の質問と回答の記録を組み立てる。
export class InteractionRecord {
  readonly id = crypto.randomUUID();
  private readonly startedAt = Date.now();
  private firstTextMs: number | null = null;
  private category: string | null = null;
  private answer = "";
  private outcome: Outcome = "answered";
  private cited: string[] = [];
  private stale = false;
  private inputTokens = 0;
  private outputTokens = 0;
  private costJpy = 0;

  observe(event: AskEvent): void {
    switch (event.event) {
      case "meta":
        this.category = event.data.category;
        break;
      case "text":
        this.firstTextMs ??= Date.now() - this.startedAt;
        this.answer += event.data.text;
        break;
      case "clarify":
        this.outcome = "clarified";
        this.answer += `\n\n聞き返し：${event.data.question}（${event.data.options.join("／")}）`;
        break;
      case "no_answer":
        this.outcome = "no_answer";
        break;
      case "fallback":
        this.outcome = event.data.reason === "budget" ? "budget" : "error";
        break;
      case "error":
        this.outcome = "error";
        break;
      case "done":
        this.cited = event.data.sources.map((s) => s.id);
        this.stale = event.data.sources.some((s) => s.freshness === "stale");
        break;
    }
  }

  // 生成AIに使ったトークン数と利用料を記録する。
  charge(usage: BetaUsage | null, costJpy: number): void {
    this.inputTokens = usage ? usage.input_tokens + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) : 0;
    this.outputTokens = usage?.output_tokens ?? 0;
    this.costJpy = costJpy;
  }

  // 質問と回答を伏せ字にして保存する。
  async save(db: D1Database, sessionId: string, question: string): Promise<void> {
    await db
      .prepare(
        `INSERT INTO interactions (id, session_id, created_at, category, question, answer, outcome, cited, stale, input_tokens, output_tokens, cost_jpy, first_text_ms, total_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        this.id,
        sessionId,
        this.startedAt,
        this.category,
        mask(question),
        mask(this.answer),
        this.outcome,
        JSON.stringify(this.cited),
        this.stale ? 1 : 0,
        this.inputTokens,
        this.outputTokens,
        this.costJpy,
        this.firstTextMs,
        Date.now() - this.startedAt,
      )
      .run();
  }
}

// フィードバックを保存する。同じ回答には最後に送られたものを残す。そのセッションの回答がなければ false を返す。
export async function saveFeedback(db: D1Database, sessionId: string, interactionId: string, resolved: boolean): Promise<boolean> {
  const { meta } = await db
    .prepare(
      `INSERT INTO feedback (interaction_id, resolved, created_at)
       SELECT id, ?, ? FROM interactions WHERE id = ? AND session_id = ?
       ON CONFLICT (interaction_id) DO UPDATE SET resolved = excluded.resolved, created_at = excluded.created_at`,
    )
    .bind(resolved ? 1 : 0, Date.now(), interactionId, sessionId)
    .run();
  return meta.changes > 0;
}
